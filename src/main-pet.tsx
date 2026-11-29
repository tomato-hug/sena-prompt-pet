import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/theme.css';
import { PetWindowApp } from './windows/pet/PetWindowApp';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <PetWindowApp />
  </React.StrictMode>
);
