// Counts the boards away from the page, so the cards keep moving smoothly.
import { odds } from "./odds.js";
self.onmessage = ({ data }) => self.postMessage({ key: data.key, list: odds(data.hands, data.board, { board2: data.board2, short: data.short }) });
