import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/theme.css';
import { WorkbenchApp } from './windows/workbench/WorkbenchApp';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <WorkbenchApp />
  </React.StrictMode>
);
