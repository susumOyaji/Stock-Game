import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('App ErrorBoundary caught error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetSavedGame = () => {
    try {
      localStorage.removeItem('kabu_quest_saved_game_v1');
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#F5F2EB] text-[#1C1F22] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-[#E2DCD0] rounded-xl p-6 space-y-4">
          <h1 className="text-lg font-bold text-[#B84432]">画面の表示中にエラーが発生しました</h1>
          <p className="text-xs text-[#4E545C] leading-relaxed">
            再読み込みして復帰できます。繰り返し発生する場合は、保存済みの途中経過をリセットしてください。
          </p>
          <p className="text-[11px] font-mono bg-[#FAF8F3] border border-[#E2DCD0] rounded-lg px-3 py-2 text-[#1C1F22] break-words">
            {this.state.error.message || String(this.state.error)}
          </p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2 text-xs font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-lg transition-colors"
            >
              再読み込み
            </button>
            <button
              type="button"
              onClick={this.handleResetSavedGame}
              className="px-4 py-2 text-xs font-bold text-[#B84432] border border-[#B84432]/40 hover:border-[#B84432] rounded-lg transition-colors"
            >
              途中経過をリセットして再読み込み
            </button>
          </div>
        </div>
      </div>
    );
  }
}
