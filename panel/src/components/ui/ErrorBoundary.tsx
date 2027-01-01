import { RotateCcw } from "lucide-react";
import { Component, type ReactNode } from "react";
import { InfoBox } from "./InfoBox";

/** Segura um erro de tela: mostra o que houve no lugar da página em branco. Mude a `key` para tentar de novo. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main role="alert" className="grade min-h-0 flex-1 overflow-y-auto px-6 py-10">
        <div className="mx-auto max-w-xl">
          <InfoBox tone="warn" title="Esta tela não pôde ser mostrada">
            <p>As análises em andamento continuam no servidor e nada foi perdido. Recarregue a página; se o erro voltar, espere as análises terminarem e reinicie o <code>main.py</code>.</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-3 flex items-center gap-1.5 rounded-lg bg-blueprint px-3 py-1.5 font-semibold text-white"><RotateCcw size={14} /> Recarregar</button>
            <p className="mt-3 text-[12px] text-muted [overflow-wrap:anywhere]">Detalhe técnico: {error.message}</p>
          </InfoBox>
        </div>
      </main>
    );
  }
}
