import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@modules/design-system'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
