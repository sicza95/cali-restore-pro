import { expect, it } from 'vitest';
import { binCopy } from './bin-copy';

it('lists restore containers in chain order and uses the matching English agreement', () => {
  expect(binCopy.en.restoreContainers(['Chapel'])).toBe(
    '“Chapel” comes back to hold this item. Its other contents stay in the Bin.',
  );
  expect(binCopy.en.restoreContainers(['Chapel', 'Nave'])).toBe(
    '“Chapel” and “Nave” come back to hold this item. Their other contents stay in the Bin.',
  );
});

it('lists restore containers in chain order with Hungarian quotes and conjunction', () => {
  expect(binCopy.hu.restoreContainers(['Kápolna'])).toBe(
    '„Kápolna” is visszaáll, hogy az elem visszakerülhessen a helyére. A többi tartalom a lomtárban marad.',
  );
  expect(binCopy.hu.restoreContainers(['Kápolna', 'Templomhajó'])).toBe(
    '„Kápolna” és „Templomhajó” is visszaáll, hogy az elem visszakerülhessen a helyére. A többi tartalom a lomtárban marad.',
  );
});
