import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { initTheme } from './theme.ts';
import { App } from './App.tsx';

initTheme();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
