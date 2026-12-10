import { Component, type ReactNode } from "react";

/** Last line of defence: a crash in one screen shows this card instead of
 *  emptying the whole window. Plain text, no providers (they may be what broke). */
export class CrashGuard extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24, font: "14px system-ui, sans-serif", color: "#e8ebf0", background: "#12151b" }}>
        <div style={{ maxWidth: 460, textAlign: "center" }}>
          <h2 style={{ margin: "0 0 8px" }}>صار خطأ غير متوقع · Something went wrong</h2>
          <p style={{ opacity: 0.7, margin: "0 0 16px" }}>بياناتك محفوظة. اضغط إعادة التحميل. · Your data is safe. Reload to continue.</p>
          <pre dir="ltr" style={{ textAlign: "left", maxHeight: 120, overflow: "auto", fontSize: 11.5, opacity: 0.6, whiteSpace: "pre-wrap" }}>{String(this.state.error.message).slice(0, 300)}</pre>
          <button type="button" onClick={() => location.reload()} style={{ marginTop: 12, padding: "8px 18px", borderRadius: 8, border: 0, background: "#2e9e6a", color: "#fff", cursor: "pointer" }}>إعادة التحميل · Reload</button>
        </div>
      </div>
    );
  }
}
