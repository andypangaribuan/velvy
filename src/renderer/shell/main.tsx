import React from 'react';
import ReactDOM from 'react-dom/client';
import '../shared/styles.css';
import { ShellApp } from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ShellApp />
  </React.StrictMode>
);
