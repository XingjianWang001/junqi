import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import './ui/styles.css'

// offline support: only in the built site, and only where the browser allows it (https or localhost)
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})

createRoot(document.getElementById('root')!).render(<App />)
