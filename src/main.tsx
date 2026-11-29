import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AuthProvider } from './contexts/AuthContext.tsx';
import { TurnstileProvider } from './contexts/TurnstileContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary fallbackTitle="Recuperação do Mods Golfo">
    <TurnstileProvider>
      <AuthProvider>
        <App />
      </AuthProvider>
    </TurnstileProvider>
  </ErrorBoundary>,
);


