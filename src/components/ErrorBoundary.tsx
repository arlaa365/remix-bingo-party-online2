import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    message: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'เกิดข้อผิดพลาดที่ไม่คาดคิด',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Application ErrorBoundary caught error:', error, info);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let friendlyDetail = 'กรุณารีเฟรชหน้าเว็บเพื่อลองใหม่อีกครั้ง';
    let diagnosticSummary: string | null = null;

    if (this.state.message) {
      try {
        const parsed = JSON.parse(this.state.message) as {
          code?: unknown;
          error?: unknown;
          operationType?: unknown;
          path?: unknown;
        };
        const errorText = typeof parsed.error === 'string' ? parsed.error : '';
        const errorCode = typeof parsed.code === 'string' ? parsed.code : null;
        if (
          errorCode === 'permission-denied' ||
          errorText.includes('Missing or insufficient permissions')
        ) {
          friendlyDetail =
            'สิทธิ์การเข้าถึงข้อมูล Firebase ไม่เพียงพอ กรุณาเข้าสู่ระบบใหม่อีกครั้ง';
        }
        const op =
          typeof parsed.operationType === 'string' ? parsed.operationType : null;
        const safePath =
          typeof parsed.path === 'string'
            ? parsed.path.replace(/^users\/[^/]+/, 'users/<uid>')
            : null;
        const parts = [
          errorCode ? `รหัส: ${errorCode}` : null,
          op ? `การทำงาน: ${op}` : null,
          safePath ? `เส้นทาง: ${safePath}` : null,
        ].filter(Boolean);
        if (parts.length > 0) {
          diagnosticSummary = parts.join(' · ');
        }
      } catch {
        if (this.state.message.includes('Missing or insufficient permissions')) {
          friendlyDetail =
            'สิทธิ์การเข้าถึงข้อมูล Firebase ไม่เพียงพอ กรุณาเข้าสู่ระบบใหม่อีกครั้ง';
        }
      }
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F7FB] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 shadow-sm text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="font-display text-lg font-extrabold text-slate-900">
            เกิดข้อผิดพลาดในการเชื่อมต่อ
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">{friendlyDetail}</p>
          {diagnosticSummary && (
            <p className="mt-2 rounded-lg bg-slate-100 px-3 py-1.5 font-mono text-[11px] text-slate-700 break-all">
              {diagnosticSummary}
            </p>
          )}
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>โหลดหน้าใหม่</span>
          </button>
        </div>
      </div>
    );
  }
}
