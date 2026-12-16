import { describe, it, expect } from 'vitest';
import { gradeWord, gradeReaction, dropGrade } from '../src/grading';

describe('word grading', () => {
  it('grades by fraction of window and typos', () => {
    expect(gradeWord(499, 1000, 0)).toBe('S');
    expect(gradeWord(499, 1000, 1)).toBe('A');
    expect(gradeWord(749, 1000, 1)).toBe('A');
    expect(gradeWord(749, 1000, 2)).toBe('B');
    expect(gradeWord(1000, 1000, 5)).toBe('B');
    expect(gradeWord(1250, 1000, 0)).toBe('C');
    expect(gradeWord(1301, 1000, 0)).toBe('MISS');
  });
  it('grades reactions in milliseconds', () => {
    expect(gradeReaction(179)).toBe('S');
    expect(gradeReaction(259)).toBe('A');
    expect(gradeReaction(349)).toBe('B');
    expect(gradeReaction(449)).toBe('C');
    expect(gradeReaction(450)).toBe('MISS');
  });
  it('drops a grade one step but never to MISS', () => {
    expect(dropGrade('S')).toBe('A');
    expect(dropGrade('B')).toBe('C');
    expect(dropGrade('C')).toBe('C');
  });
});
