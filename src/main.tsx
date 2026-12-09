import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthGate } from './auth/AuthGate'
import { observeMobileKeyboard } from './viewport'
import './styles.css'

const stopObservingKeyboard = observeMobileKeyboard()
import.meta.hot?.dispose(stopObservingKeyboard)

createRoot(document.getElementById('root')!).render(
  <StrictMode><AuthGate /></StrictMode>,
)
