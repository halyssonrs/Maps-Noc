import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import { App } from './App';
import { SecureApp } from './SecureApp';
import './styles.css';
import { initializeTheme, ThemeProvider } from './ThemeControl';

initializeTheme();
createRoot(document.getElementById('root')!).render(<ThemeProvider>
  {import.meta.env.VITE_SOUL_AUTH_REQUIRED === 'true' ? <SecureApp /> : <App />}
</ThemeProvider>);
