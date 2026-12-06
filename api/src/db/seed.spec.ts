import { parseProcurement, parseSupplyFactor } from './seed';

describe('seed parsers', () => {
  it('同行供货价', () => {
    expect(parseSupplyFactor('原价')).toBe(1);
    expect(parseSupplyFactor('9折')).toBe(0.9);
    expect(parseSupplyFactor('8.5折')).toBe(0.85);
    expect(parseSupplyFactor('')).toBeNull();
  });
  it('采购类型', () => {
    expect(parseProcurement('A')).toBe('A');
    expect(parseProcurement('A/B')).toBe('B');
    expect(parseProcurement('B/C')).toBe('C');
  });
});
