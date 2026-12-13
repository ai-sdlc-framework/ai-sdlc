import { createRoot } from 'react-dom/client';
import '../design/tokens.css';
import '../design/base.css';
import { Gallery } from './Gallery.js';

createRoot(document.getElementById('root')!).render(<Gallery />);
