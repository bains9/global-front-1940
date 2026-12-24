// Loads the real board into the engine. Server and client import this once.
import { LANDS, SEAS, CANALS, EXTRA_ADJ, REMOVE_ADJ } from './data/territories.js';
import { ADJ } from './data/adjacency.js';
import { SETUP } from './data/setup.js';
import { TAGS } from './data/politics.js';
import { useMap } from './map.js';

useMap({ lands: LANDS, seas: SEAS, adj: ADJ, canals: CANALS, tags: TAGS });

export { LANDS, SEAS, CANALS, ADJ, SETUP, EXTRA_ADJ, REMOVE_ADJ, TAGS };
