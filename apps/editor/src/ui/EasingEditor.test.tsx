import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EasingEditor } from './EasingEditor';

afterEach(cleanup);

describe('07.8 easing editor: P1 spring (03 § 3.5)', () => {
  it('picks the Spring preset, edits its parameters and shows the settle time', () => {
    const onApply = vi.fn();
    render(<EasingEditor value={null} onApply={onApply} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Spring' }));
    expect(screen.getByRole('button', { name: 'Spring' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByText('spring(170, 26, 1) · settles in 702 ms')).toBeTruthy();
    // The Bézier coordinates give way to the spring's fields.
    expect(screen.queryByLabelText('x1')).toBeNull();
    const damping = screen.getByLabelText('Damping');
    fireEvent.focus(damping);
    fireEvent.change(damping, { target: { value: '10' } });
    fireEvent.blur(damping);
    // An invalid value is not taken.
    const mass = screen.getByLabelText('Mass');
    fireEvent.focus(mass);
    fireEvent.change(mass, { target: { value: '0' } });
    fireEvent.blur(mass);
    expect((screen.getByLabelText('Mass') as HTMLInputElement).value).toBe('1');
    expect(screen.getByText(/^spring\(170, 10, 1\) · settles in \d+ ms$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith({ spring: { stiffness: 170, damping: 10, mass: 1 } });
  });

  it('opens on an authored spring and fills in missing fields', () => {
    render(
      <EasingEditor
        value={{ spring: { stiffness: 300 } }}
        onApply={() => {}}
        onCancel={() => {}}
      />,
    );
    expect((screen.getByLabelText('Stiffness') as HTMLInputElement).value).toBe('300');
    expect((screen.getByLabelText('Damping') as HTMLInputElement).value).toBe('26');
    expect(screen.getByText(/^spring\(300, 26, 1\) · settles in \d+ ms$/)).toBeTruthy();
  });
});
