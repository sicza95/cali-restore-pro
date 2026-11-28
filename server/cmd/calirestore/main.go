package main

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sicza95/cali-restore-pro/server/internal/config"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
	"github.com/sicza95/cali-restore-pro/server/internal/live"
	"github.com/sicza95/cali-restore-pro/server/internal/mailer"
	"github.com/sicza95/cali-restore-pro/server/internal/oparchive"
	"github.com/sicza95/cali-restore-pro/server/internal/orgs"
	"github.com/sicza95/cali-restore-pro/server/internal/platform"
	"github.com/sicza95/cali-restore-pro/server/internal/projects"
	"github.com/sicza95/cali-restore-pro/server/migrations"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := run(ctx, os.Args[1:]); err != nil {
		logCommandFailure(slog.Default(), err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	if len(args) != 1 {
		return errors.New("usage: calirestore serve|worker|migrate|check-config|verify-restored-objects|bootstrap-superuser|healthcheck|worker-healthcheck")
	}
	if args[0] == "healthcheck" {
		return healthcheck()
	}
	if args[0] == "worker-healthcheck" {
		p := os.Getenv("WORKER_HEARTBEAT_FILE")
		if p == "" {
			p = "/tmp/worker-heartbeat"
		}
		info, err := os.Stat(p)
		if err != nil || time.Since(info.ModTime()) > 20*time.Second {
			return errors.New("worker unavailable")
		}
		return nil
	}
	if args[0] != "serve" && args[0] != "worker" && args[0] != "migrate" && args[0] != "verify-restored-objects" && args[0] != "bootstrap-superuser" && args[0] != "check-config" {
		return errors.New("unknown command")
	}
	c, err := config.Load()
	if err != nil {
		return err
	}
	if args[0] == "serve" || args[0] == "worker" || args[0] == "check-config" {
		if err := config.CheckProduction(c, os.Getenv, args[0]); err != nil {
			return err
		}
	}
	if args[0] == "check-config" {
		slog.Info("configuration valid", "mode", c.Mode)
		return nil
	}
	pc, err := pgxpool.ParseConfig(c.DatabaseURL)
	if err != nil {
		return errors.New("invalid database configuration")
	}
	pc.MaxConns = 8
	pc.MinConns = 0
	pc.MaxConnIdleTime = 5 * time.Minute
	pc.MaxConnLifetime = time.Hour
	pool, err := pgxpool.NewWithConfig(ctx, pc)
	if err != nil {
		return errors.New("cannot create database pool")
	}
	defer pool.Close()
	if args[0] == "migrate" {
		mctx, cancel := context.WithTimeout(ctx, 60*time.Second)
		defer cancel()
		if err := migrations.Apply(mctx, pool); err != nil {
			return errors.New("migration failed; check database availability, role and migration history")
		}
		slog.Info("migrations applied")
		return nil
	}
	ready := func(ctx context.Context) error {
		if err := migrations.Check(ctx, pool); err != nil {
			return err
		}
		var pending, retired bool
		err := pool.QueryRow(ctx, `SELECT coalesce(current_setting('calirestore.restore_pending',true),'')='on',
 coalesce(current_setting('calirestore.authority_retired',true),'')='on'`).Scan(&pending, &retired)
		if err == nil && retired && args[0] != "worker" {
			return errors.New("database authority retired")
		}
		if err == nil && pending && args[0] != "verify-restored-objects" {
			return errors.New("restore verification pending")
		}
		if err == nil && !pending && args[0] == "verify-restored-objects" {
			return errors.New("restore verification requires a gated database")
		}
		return err
	}
	start, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := ready(start); err != nil {
		return errors.New("database or schema not ready; run migrations first")
	}
	if args[0] == "bootstrap-superuser" {
		return bootstrap(ctx, pool)
	}
	identities, err := identity.New(pool)
	if err != nil {
		return errors.New("identity initialization failed")
	}
	hosted := projects.NewWithBin(pool, identities, projects.BinOptions{Writes: c.BinWrites, Collection: c.BinCollection})
	objectRoot := filepath.Join(c.ObjectDir, "encrypted-v1")
	if err := os.MkdirAll(objectRoot, 0700); err != nil {
		return errors.New("cannot initialize encrypted object storage")
	}
	if args[0] == "verify-restored-objects" {
		if err := hosted.VerifyRestoredObjects(ctx, objectRoot); err != nil {
			return errRestoreVerification
		}
		return nil
	}
	keyPath := os.Getenv("MAIL_KEY_FILE")
	if !filepath.IsAbs(keyPath) {
		return errors.New("MAIL_KEY_FILE must be an absolute mounted secret path")
	}
	keyText, err := os.ReadFile(keyPath)
	if err != nil {
		return errors.New("cannot read mail key")
	}
	key, err := hex.DecodeString(strings.TrimSpace(string(keyText)))
	if err != nil || identities.ConfigureMail(key, c.Origin) != nil {
		return errors.New("invalid mail key")
	}
	if args[0] == "worker" {
		address, from := os.Getenv("SMTP_ADDRESS"), os.Getenv("SMTP_FROM")
		if address == "" || from == "" {
			return errors.New("SMTP_ADDRESS and SMTP_FROM are required")
		}
		password := ""
		if path := os.Getenv("SMTP_PASSWORD_FILE"); path != "" {
			data, e := os.ReadFile(path)
			if e != nil {
				return errors.New("cannot read SMTP password")
			}
			password = strings.TrimRight(string(data), "\r\n")
		}
		send := mailer.SMTPTransport(address, from, os.Getenv("SMTP_USERNAME"), password, c.Mode == "production")
		return worker(ctx, c, ready, func(ctx context.Context) error {
			archives := oparchive.Expire(ctx, pool, "/data/operational-backups")
			var retired bool
			err := pool.QueryRow(ctx, "SELECT coalesce(current_setting('calirestore.authority_retired',true),'')='on'").Scan(&retired)
			if err != nil || retired {
				return errors.Join(archives, err)
			}
			return errors.Join(
				archives,
				hosted.PurgeDeleted(ctx, objectRoot),
				hosted.CleanExpiredFiles(ctx, objectRoot),
				identities.DeliverMail(ctx, send),
			)
		})
	}
	if _, err := os.Stat(filepath.Join(c.StaticDir, "index.html")); err != nil {
		return errors.New("frontend build missing")
	}
	if identities.ConfigurePasskeys(c.Origin) != nil {
		slog.Info("passkey sign-in unavailable for this APP_ORIGIN; password sign-in only")
	}
	auth := identity.NewHTTP(identities, c.Origin, strings.HasPrefix(c.Origin, "https://"))
	files := projects.NewHTTP(auth, hosted)
	files.EnableFiles(objectRoot)
	organisations := orgs.NewHTTP(auth, orgs.New(pool, identities))
	notices := live.NewHub()
	go notices.Run(ctx, pool)
	srv := &http.Server{ErrorLog: log.New(httpDiagnostic{slog.Default()}, "", 0), Addr: c.Address, Handler: platform.Handler(os.DirFS(c.StaticDir), ready, auth.Register, files.Register, organisations.Register, notices.Routes(auth, pool)), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 1 << 20}
	srv.RegisterOnShutdown(notices.Close)
	stopped := make(chan error, 1)
	go func() { stopped <- srv.ListenAndServe() }()
	slog.Info("HTTP server started")
	select {
	case err := <-stopped:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), c.ShutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		_ = srv.Close()
		return errors.New("HTTP shutdown timed out")
	}
	return nil
}

func bootstrap(ctx context.Context, pool *pgxpool.Pool) error {
	path := os.Getenv("BOOTSTRAP_CREDENTIAL_FILE")
	if !filepath.IsAbs(path) {
		return errors.New("BOOTSTRAP_CREDENTIAL_FILE must be an absolute mounted secret path")
	}
	f, err := os.Open(path)
	if err != nil {
		return errors.New("cannot read bootstrap credential file")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > 4096 {
		return errors.New("invalid bootstrap credential file")
	}
	var credential struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	d := json.NewDecoder(io.LimitReader(f, 4097))
	d.DisallowUnknownFields()
	if err := d.Decode(&credential); err != nil {
		return errors.New("invalid bootstrap credential file")
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return errors.New("invalid bootstrap credential file")
	}
	if err := identity.Bootstrap(ctx, pool, credential.Email, credential.Password); err != nil {
		return errors.New("bootstrap refused; check credentials, migration role and bootstrap state")
	}
	slog.Info("superuser bootstrap complete")
	return nil
}

func worker(ctx context.Context, c config.Config, ready platform.Readiness, deliver func(context.Context) error) error {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	defer os.Remove(c.HeartbeatFile)
	wasReady := false
	for {
		check, cancel := context.WithTimeout(ctx, 12*time.Second)
		err := ready(check)
		if err == nil {
			err = deliver(check)
		}
		cancel()
		if err == nil {
			err = os.WriteFile(c.HeartbeatFile, []byte("ready\n"), 0600)
		} else {
			_ = os.Remove(c.HeartbeatFile)
		}
		isReady := err == nil
		if isReady != wasReady {
			slog.Info("worker dependency state", "ready", isReady)
			wasReady = isReady
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}

func healthcheck() error {
	u := os.Getenv("HEALTHCHECK_URL")
	if u == "" {
		u = "http://127.0.0.1:8080/health/ready"
	}
	c := http.Client{Timeout: 3 * time.Second}
	r, err := c.Get(u)
	if err != nil {
		return errors.New("app unavailable")
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return fmt.Errorf("app not ready: %d", r.StatusCode)
	}
	return nil
}
