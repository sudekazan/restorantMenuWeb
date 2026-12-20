import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { initSentry } from './lib/sentry.js';

initSentry(); // VITE_SENTRY_DSN yoksa hiçbir şey yapmaz

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
