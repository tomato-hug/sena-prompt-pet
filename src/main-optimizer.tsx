import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/theme.css';
import { OptimizerWindowApp } from './windows/optimizer/OptimizerWindowApp';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <OptimizerWindowApp />
  </React.StrictMode>
);
