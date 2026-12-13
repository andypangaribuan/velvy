import React from 'react';
import ReactDOM from 'react-dom/client';
import '../shared/styles.css';
import { ApiInspectorApp } from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ApiInspectorApp />
  </React.StrictMode>
);
