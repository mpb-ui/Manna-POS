import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";

if (process.env.NODE_ENV !== "test") throw new Error("Retail label fixtures require NODE_ENV=test.");

// Fixed synthetic codes make the diagnostic PDFs reproducible.
const randomInt = crypto.randomInt;
const barcodeNumbers = [60_598_507, 19_235_227, 76_499_669, 3_741_952, 34_404_636, 94_563_421, 12_345_678, 23_456_789];
crypto.randomInt = (...args) => {
  if (barcodeNumbers.length && args.length === 1 && args[0] === 100_000_000) return barcodeNumbers.shift();
  return randomInt(...args);
};
syncBuiltinESMExports();
