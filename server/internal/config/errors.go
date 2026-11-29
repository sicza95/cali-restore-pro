package config

import "errors"

// validationError contains only operator guidance, never environment values or
// wrapped parser/filesystem errors. Keep construction private to this package.
type validationError struct{ message string }

func (e *validationError) Error() string { return e.message }

func invalid(message string) error { return &validationError{message} }

// ValidationMessage returns only the trusted diagnostic, discarding any wrapper
// that could contain a DSN, secret, or filesystem path.
func ValidationMessage(err error) (string, bool) {
	var validation *validationError
	if errors.As(err, &validation) {
		return validation.message, true
	}
	return "", false
}

var (
	ErrInsecureProductionOrigin = invalid("production APP_ORIGIN requires HTTPS")
	ErrUnreadablePasswordFile   = invalid("DB_PASSWORD_FILE must name a readable password file")
	ErrMailKeyPath              = invalid("MAIL_KEY_FILE must be an absolute mounted secret path")
	ErrMailKeyRead              = invalid("MAIL_KEY_FILE must name a readable secret file")
	ErrMailKeyFormat            = invalid("MAIL_KEY_FILE must contain a 64-character hexadecimal key (32 bytes)")
	ErrSMTPSettings             = invalid("SMTP_ADDRESS must be host:port of a mail relay; SMTP_FROM must be a valid sender address")
	ErrSMTPPasswordRead         = invalid("SMTP_PASSWORD_FILE must name a readable password file")
	ErrBootstrapPath            = invalid("BOOTSTRAP_CREDENTIAL_FILE must be an absolute mounted secret path")
	ErrBootstrapRead            = invalid("BOOTSTRAP_CREDENTIAL_FILE must name a readable credential file")
	ErrBootstrapFormat          = invalid("BOOTSTRAP_CREDENTIAL_FILE must contain one JSON object with email and password fields, at most 4096 bytes")
	ErrDatabaseFormat           = invalid("DB_HOST and DB_PORT must form a PostgreSQL host:port; DB_NAME and DB_USER must be valid database and role names; DB_SSLMODE must be disable or verify-full")
	ErrStaticFiles              = invalid("STATIC_DIR must contain a readable frontend build with index.html")
)
