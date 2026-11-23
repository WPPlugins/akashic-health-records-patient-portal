import { Component, Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { Spinner } from "../ui/spinner";

type BoundaryProps = { children: ReactNode; recovery?: ReactNode; className?: string };

class LoadBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div role="alert" className={this.props.className ?? "p-4 space-y-3"}>
          <p>This screen could not load. Reload the page to try again.</p>
          <button type="button" className="btn btn-blue" onClick={() => window.location.reload()}>
            Reload page
          </button>
          {this.props.recovery}
        </div>
      );
    }
    return this.props.children;
  }
}

const LoadingView = () => <div className="p-4"><Spinner label="Loading screen" /></div>;

// Each leaf waits inside its existing gates; the shell and providers stay mounted.
export function deferredView<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  options: { loading?: ReactNode; recovery?: ReactNode; className?: string } = {},
): ComponentType<Props> {
  // The loader checks the props; these page and dialog wrappers do not forward refs.
  const View = lazy(load) as unknown as ComponentType<Props>;
  return function DeferredView(props: Props) {
    return (
      <LoadBoundary recovery={options.recovery} className={options.className}>
        <Suspense fallback={options.loading ?? <LoadingView />}>
          <View {...props} />
        </Suspense>
      </LoadBoundary>
    );
  };
}
