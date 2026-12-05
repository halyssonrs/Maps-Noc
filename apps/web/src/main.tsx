import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import { App } from './App';
import { SecureApp } from './SecureApp';
import './styles.css';

createRoot(document.getElementById('root')!).render(import.meta.env.VITE_SOUL_AUTH_REQUIRED === 'true' ? <SecureApp /> : <App />);
