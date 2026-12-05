import React from 'react';
import ReactDOM from 'react-dom/client';
import { MobileApp } from './windows/mobile/MobileApp';
import './styles/theme.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <MobileApp />
  </React.StrictMode>
);
