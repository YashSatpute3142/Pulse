import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { participantLabels } from './labels.js';
import { ParticipantRow } from './components/ParticipantRow.jsx';

const u = (id, displayName, username) => ({ user: { id, displayName, username, avatarUrl: null }, joinedAt: '2026-12-18T10:00:00.000Z' });

describe('participant labels (BUG-6)', () => {
  it('keeps the first word when it is unique', () => {
    const l = participantLabels([u('1', 'Meera Rao', 'meera'), u('2', 'Aarav Kapoor', 'aarav')]);
    expect([...l.values()]).toEqual(['Meera', 'Aarav']);
  });
  it('uses the full name when first words collide', () => {
    const l = participantLabels([u('1', 'Ann Lee', 'annl'), u('2', 'Ann Park', 'annp'), u('3', 'Meera Rao', 'meera')]);
    expect(l.get('1')).toBe('Ann Lee');
    expect(l.get('2')).toBe('Ann Park');
    expect(l.get('3')).toBe('Meera');
  });
  it('adds @username when even the full names are identical', () => {
    const l = participantLabels([u('1', 'X9', 'x9a'), u('2', 'X9', 'x9b')]);
    expect(l.get('1')).toBe('X9 (@x9a)');
    expect(l.get('2')).toBe('X9 (@x9b)');
    expect(l.get('1')).not.toBe(l.get('2'));
  });
  it('compares case-insensitively', () => {
    const l = participantLabels([u('1', 'ann lee', 'a'), u('2', 'Ann Park', 'b')]);
    expect(l.get('1')).toBe('ann lee');
  });
  it('renders distinguishable labels in the participant row', () => {
    const room = { hostId: '1', participants: [u('1', 'Ann Lee', 'annl'), u('2', 'Ann Park', 'annp')] };
    render(<ParticipantRow room={room} canInvite={false} />);
    const list = screen.getByRole('list', { name: 'Participants' });
    expect(within(list).getByText('Ann Lee')).toBeInTheDocument();
    expect(within(list).getByText('Ann Park')).toBeInTheDocument();
    expect(within(list).queryByText('Ann')).toBeNull();
  });
});
