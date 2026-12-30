import type { Tool } from '../tool.js';
import { BUILD } from './build.js';
import { LOOK } from './look.js';
import { RECORDS } from './records.js';
import { START } from './start.js';
import { UNDO } from './undo.js';

export const TOOLS: readonly Tool[] = [...START, ...LOOK, ...BUILD, ...UNDO, ...RECORDS];
