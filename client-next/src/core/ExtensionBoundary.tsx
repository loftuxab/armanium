import { Component, type ReactNode } from 'react';
import { useT } from './i18n';

function Failed() {
  const t = useT();
  return <p className="state-error" role="alert">{t('extensionError')}</p>;
}

/**
 * Keeps an error thrown while rendering fork code (a page, a banner, a panel tab) inside that part: the rest of the
 * app stays usable and the part shows `fallback`, by default a short message. When `resetKey` changes (the address,
 * say) it tries again, without remounting a part that did not fail. Errors in event handlers and asynchronous code are
 * not render errors and are not caught.
 */
export class ExtensionBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; resetKey?: unknown }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: { resetKey?: unknown }, before: { failed: boolean }) {
    // Failed before this update too: an error in the update that brought the new key is not retried at once.
    if (before.failed && this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? <Failed />) : this.props.children;
  }
}
