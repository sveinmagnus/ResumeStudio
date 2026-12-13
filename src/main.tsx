import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { UpdateWatcher } from './components/UpdateStalledNotice'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    {/* Beside the routes, not in them: the tab follows an update wherever it is. */}
    <UpdateWatcher />
  </React.StrictMode>
)
