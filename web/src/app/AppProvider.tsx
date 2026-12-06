import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useStore } from "zustand";

import type { AppInstance } from "./createApp";
import type { AppActions } from "../sync/actions";
import type { AppState } from "../state/store";

const AppContext = createContext<AppInstance | null>(null);

export function AppProvider({ app, children }: { app: AppInstance; children: ReactNode }) {
  useEffect(() => {
    app.start();
    return () => app.dispose();
  }, [app]);
  return <AppContext.Provider value={app}>{children}</AppContext.Provider>;
}

function useApp(): AppInstance {
  const app = useContext(AppContext);
  if (!app) {
    throw new Error("AppProvider is missing");
  }
  return app;
}

export function useAppSelector<T>(selector: (state: AppState) => T): T {
  const app = useApp();
  return useStore(app.store.api, selector);
}

export function useAppActions(): AppActions {
  return useApp().actions;
}

export function useDialogActions() {
  return useApp().dialogActions;
}

export function useMessageActions() {
  return useApp().messageActions;
}

export function useReceiptActions() {
  return useApp().receiptActions;
}

export function useAvatarActions() {
  return useApp().avatarActions;
}
