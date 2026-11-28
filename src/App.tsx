import { Component, type ReactNode } from 'react';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" style={{ padding: '16px', color: '#a8423a', textAlign: 'center' }}>
          오류가 발생했습니다: {this.state.message}
        </div>
      );
    }
    return this.props.children ?? null;
  }
}

export default function App() {
  return <ErrorBoundary />;
}
