import { describe, expect, it } from 'vitest';
import { editorInsets } from './insets';

describe('surface editor insets', () => {
  it('reserves just the top bar when the panels are closed', () => {
    const expected = { top: 58, left: 0, right: 0, bottom: 0 };
    expect(editorInsets(58, 0, 0, false)).toEqual(expected);
    expect(editorInsets(58, 0, 0, true)).toEqual(expected);
  });

  it('reserves the right panel in landscape and the bottom sheet in portrait', () => {
    expect(editorInsets(58, 340, 776, false)).toEqual({ top: 58, left: 0, right: 340, bottom: 0 });
    expect(editorInsets(58, 834, 420, true)).toEqual({ top: 58, left: 0, right: 0, bottom: 420 });
  });
});
