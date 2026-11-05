import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './app/app.css';

// Dev-only crispness test page (ticket 22): `npm run dev`, then open /?crispness
const CrispnessPage = import.meta.env.DEV && location.search.includes('crispness');

async function main() {
  const Root = CrispnessPage ? (await import('./render/CrispnessPage')).CrispnessPage : App;
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}
void main();
