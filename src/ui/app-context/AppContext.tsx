import { createContext, createMemo, createSignal, onCleanup, untrack, useContext } from 'solid-js';
import type { JSX } from 'solid-js';
import { createAccountAccess } from '../account-access/createAccountAccess';
import { createRouter, type Router } from '../router/createRouter';

/**
 * Display names of records the URL points at (projects, surfaces), keyed by ID, for the shell's
 * breadcrumbs and title. They are local vault data, so only a screen holding the unlocked vault
 * provides them, and they last only as long as that screen: when it unmounts (vault locked,
 * signed out, another account) the names leave the shell too.
 */
function createRecords<T>() {
  type Source = () => Readonly<Record<string, T>>;
  const [sources, setSources] = createSignal<readonly Source[]>([]);
  const records = createMemo(() => Object.assign({}, ...sources().map((source) => source())));
  /** Call inside a component; the records go away when it is cleaned up. */
  const provide = (source: Source) => {
    setSources((list) => [...list, source]);
    onCleanup(() => setSources((list) => list.filter((entry) => entry !== source)));
  };
  return [records as Source, provide] as const;
}

function createNames() {
  const [names, provideNames] = createRecords<string>();
  /**
   * The ID of the object a surface belongs to, keyed by surface ID: a surface URL does not name
   * its object, so the shell's trail links the object step from this. Same lifetime as `names`.
   */
  const [surfaceObjects, provideSurfaceObjects] = createRecords<string>();
  const [reviewableProjects, provideReviewableProjects] = createRecords<boolean>();
  return {
    names,
    provideNames,
    surfaceObjects,
    provideSurfaceObjects,
    reviewableProjects,
    provideReviewableProjects,
  };
}

/** Account session, language, requests, the router and record names, shared by every screen. */
export function createApp(router = createRouter()) {
  return { ...createAccountAccess(router), ...createNames(), router };
}

export type App = ReturnType<typeof createApp>;

const AppContext = createContext<App>();

/** Creates the app once for its subtree; `value` lets a host such as a story supply its own. */
export function AppProvider(props: { value?: App; router?: Router; children: JSX.Element }) {
  const app = untrack(() => props.value) ?? createApp(untrack(() => props.router));
  return <AppContext.Provider value={app}>{props.children}</AppContext.Provider>;
}

/** The app context. Screens call this instead of taking a `model` prop. */
export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp() needs an <AppProvider> above it.');
  return app;
}
