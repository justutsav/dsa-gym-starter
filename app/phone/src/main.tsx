import '@fontsource-variable/archivo/wdth.css';
import '../../client/src/styles/tokens.css';
import '../../client/src/styles/base.css';
import './phone.css';
import { Capacitor } from '@capacitor/core';
import { createRoot } from 'react-dom/client';
import { Phone } from './Phone';

// phone.css keeps the page clear of an iPhone's clock and home bar; Android's shell does that itself
document.documentElement.dataset.system = Capacitor.getPlatform();
createRoot(document.getElementById('root')!).render(<Phone />);
