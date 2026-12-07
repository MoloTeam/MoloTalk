import { Component, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useAppSelector } from "./AppProvider";
import { Button } from "../ui/primitives";

class Boundary extends Component<{
  children: ReactNode;
  authenticated: boolean;
  locationKey: string;
  onNavigate(): void;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    // The exception stays out of the UI and out of reports.
  }

  componentDidUpdate(previous: Readonly<{ locationKey: string }>, previousState: Readonly<{ failed: boolean }>) {
    if (previous.locationKey !== this.props.locationKey && previousState.failed && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="mx-auto my-8 w-full max-w-md rounded-lg border border-border bg-surface p-5 shadow-panel" role="alert" aria-label="Ошибка интерфейса" data-testid="app-error">
        <h1 className="text-xl font-semibold">Не удалось показать страницу</h1>
        <p className="mt-2 text-sm text-muted">Попробуйте открыть представление заново.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => this.setState({ failed: false })}>Повторить</Button>
          <Button variant="secondary" onClick={this.props.onNavigate}>
            {this.props.authenticated ? "К диалогам" : "Войти"}
          </Button>
        </div>
      </section>
    );
  }
}

export function AppErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const authenticated = useAppSelector((state) => state.session === "authenticated");
  return (
    <Boundary
      locationKey={location.key}
      authenticated={authenticated}
      onNavigate={() => navigate(authenticated ? "/chats" : "/login", { replace: true })}
    >
      {children}
    </Boundary>
  );
}
