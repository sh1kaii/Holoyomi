import { CompanionWindow } from './components/CompanionWindow.tsx';
import { OverlayWindow } from './components/OverlayWindow.tsx';

export function App() {
  const params = new URLSearchParams(window.location.search);
  const windowKind = params.get('window') ?? 'companion';

  if (windowKind === 'overlay') {
    document.body.classList.add('overlay-body');
    return <OverlayWindow />;
  }

  document.body.classList.add('companion-body');
  return <CompanionWindow />;
}
