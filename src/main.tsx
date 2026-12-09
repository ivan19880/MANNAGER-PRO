import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthGate } from './auth/AuthGate'
import { UpdatePrompt } from './push/UpdatePrompt'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode><UpdatePrompt /><AuthGate /></StrictMode>,
)
