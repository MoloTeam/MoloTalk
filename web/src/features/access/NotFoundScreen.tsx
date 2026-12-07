import { Link } from "react-router-dom";

export function NotFoundScreen() {
  return (
    <section className="mx-auto my-8 w-full max-w-md rounded-lg border border-border bg-surface p-5 shadow-panel" aria-label="Страница не найдена">
      <h1 className="text-xl font-semibold">Страница не найдена</h1>
      <p className="mt-2 text-sm text-muted">Такого раздела нет. Вернитесь к диалогам или войдите снова.</p>
      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        <Link to="/chats" className="underline">К диалогам</Link>
        <Link to="/login" className="underline">Войти</Link>
      </div>
    </section>
  );
}
