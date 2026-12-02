import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

interface Props {
  children: ReactNode
}
interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected rendering error' }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[SMILECare UI ErrorBoundary]:', error, info)
  }

  override render() {
    if (!this.state.hasError) return this.props.children

    return (
      <div className="auth-page" role="alert">
        <div className="card narrow stack" style={{ textAlign: 'center', padding: 32 }}>
          <div style={{ margin: '0 auto', color: '#DC2626' }}>
            <AlertTriangle size={42} />
          </div>
          <h2>Something interrupted this screen</h2>
          <p className="muted">{this.state.message}</p>
          <button
            className="btn btn-primary"
            onClick={() => {
              this.setState({ hasError: false, message: '' })
              window.location.reload()
            }}
          >
            <RotateCcw size={18} /> Reload SMILECare Workspace
          </button>
        </div>
      </div>
    )
  }
}
