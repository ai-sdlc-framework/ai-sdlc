import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ActionMenu,
  AppShell,
  Button,
  ButtonGroup,
  Card,
  CardRow,
  ChoiceMenu,
  CodeBlock,
  ConnectionStatus,
  ContentPane,
  Dialog,
  EmptyState,
  ErrorState,
  KeyValueList,
  List,
  ListRow,
  LoadingState,
  MenuColumn,
  MenuItem,
  Notice,
  RowId,
  RowMeta,
  Sidebar,
  SidebarHeading,
  StatusBadge,
  STATUSES,
  statusOf,
  Table,
  TextField,
  ThemeMenu,
  Tooltip,
} from './index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  // jsdom lacks what the popper of Radix measures with.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.hasPointerCapture ??= () => false;
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-theme');
  localStorage.clear();
});

async function mount(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  return el;
}

const key = (target: Element, k: string) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
const click = (target: Element | null) =>
  act(async () => {
    (target as HTMLElement).click();
  });

describe('Button', () => {
  it('renders the four variants as native buttons that are never submit by default', async () => {
    const el = await mount(
      <>
        {(['primary', 'secondary', 'ghost', 'danger'] as const).map((v) => (
          <Button key={v} variant={v}>
            {v}
          </Button>
        ))}
        <Button>default</Button>
      </>,
    );
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.map((b) => b.dataset.variant)).toEqual([
      'primary',
      'secondary',
      'ghost',
      'danger',
      'secondary',
    ]);
    expect(buttons.every((b) => b.type === 'button')).toBe(true);
    expect(buttons[0]!.className).toContain('primary');
  });

  it('is activated by click and is in the tab order unless disabled', async () => {
    const onClick = vi.fn();
    const el = await mount(
      <>
        <Button onClick={onClick}>go</Button>
        <Button disabled>no</Button>
      </>,
    );
    const [go, no] = [...el.querySelectorAll('button')];
    expect(go!.tabIndex).toBe(0);
    await click(go!);
    expect(onClick).toHaveBeenCalledTimes(1);
    await click(no!);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('groups buttons under a label', async () => {
    const el = await mount(
      <ButtonGroup label="State">
        <Button aria-pressed={true}>a</Button>
      </ButtonGroup>,
    );
    expect(el.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('State');
  });
});

describe('StatusBadge', () => {
  it('shows each of the five states with its word', async () => {
    const el = await mount(
      <>
        {STATUSES.map((s) => (
          <StatusBadge key={s} status={s} />
        ))}
      </>,
    );
    const badges = [...el.querySelectorAll('[data-status]')];
    expect(badges.map((b) => b.textContent)).toEqual([...STATUSES]);
    expect(badges.map((b) => (b as HTMLElement).dataset.status)).toEqual([...STATUSES]);
    expect(el.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('takes its own label', async () => {
    const el = await mount(<StatusBadge status="done">3 done</StatusBadge>);
    expect(el.textContent).toBe('3 done');
  });

  it('maps service words to a state', () => {
    expect(statusOf('open')).toBe('waiting');
    expect(statusOf('In Progress')).toBe('running');
    expect(statusOf('blocked')).toBe('held');
    expect(statusOf('failed')).toBe('failed');
    expect(statusOf('answered')).toBe('done');
    expect(statusOf('unheard-of')).toBeNull();
    expect(statusOf(null)).toBeNull();
  });
});

describe('MenuItem', () => {
  it('marks the current entry for assistive technology and draws it selected', async () => {
    const el = await mount(
      <>
        <MenuItem selected>one</MenuItem>
        <MenuItem>two</MenuItem>
        <MenuItem semantics="pressed" selected>
          three
        </MenuItem>
      </>,
    );
    const [one, two, three] = [...el.querySelectorAll('button')];
    expect(one!.getAttribute('aria-current')).toBe('page');
    expect(one!.dataset.selected).toBe('true');
    expect(one!.className).toContain('selected');
    expect(two!.hasAttribute('aria-current')).toBe(false);
    expect(two!.className).not.toContain('selected');
    expect(three!.getAttribute('aria-pressed')).toBe('true');
  });

  it('is reached by Tab order and activated with a click', async () => {
    const onClick = vi.fn();
    const el = await mount(<MenuItem onClick={onClick}>x</MenuItem>);
    const b = el.querySelector('button')!;
    b.focus();
    expect(document.activeElement).toBe(b);
    await click(b);
    expect(onClick).toHaveBeenCalled();
  });
});

describe('AppShell', () => {
  it('has a title bar, a project sidebar, a per-project menu and a content pane', async () => {
    const el = await mount(
      <AppShell
        title="AI-SDLC"
        status={<ConnectionStatus state="connected">ok</ConnectionStatus>}
        actions={<span>act</span>}
      >
        <Sidebar aria-label="Projects sidebar">
          <SidebarHeading>Projects</SidebarHeading>
        </Sidebar>
        <MenuColumn aria-label="Menu">menu</MenuColumn>
        <ContentPane aria-label="Content">content</ContentPane>
      </AppShell>,
    );
    expect(el.querySelector('header h1')?.textContent).toBe('AI-SDLC');
    expect(el.querySelector('main aside')).not.toBeNull();
    expect(el.querySelector('main nav[aria-label="Menu"]')).not.toBeNull();
    expect(el.querySelector('main section[aria-label="Content"]')).not.toBeNull();
    expect(el.textContent).toContain('act');
  });

  it('announces a connection problem and nothing else', async () => {
    const el = await mount(
      <>
        <ConnectionStatus state="connecting">connecting</ConnectionStatus>
        <ConnectionStatus state="connected">connected</ConnectionStatus>
        <ConnectionStatus state="problem">down</ConnectionStatus>
      </>,
    );
    expect([...el.querySelectorAll('[role="alert"]')].map((a) => a.textContent)).toEqual(['down']);
  });
});

describe('List, rows and table', () => {
  it('renders rows with a detail beneath the row', async () => {
    const el = await mount(
      <List aria-label="Things">
        <ListRow data-x="1" detail={<p>detail</p>}>
          <RowId>ID-1</RowId>
          <RowMeta>meta</RowMeta>
        </ListRow>
        <ListRow selected>second</ListRow>
      </List>,
    );
    const rows = el.querySelectorAll('li');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.getAttribute('data-x')).toBe('1');
    expect(rows[0]!.textContent).toBe('ID-1metadetail');
    expect(rows[1]!.className).toContain('selected');
    expect(el.querySelector('ul')!.className).toContain('list');
  });

  it('renders a table with a header', async () => {
    const el = await mount(
      <Table aria-label="T">
        <thead>
          <tr>
            <th>A</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
          </tr>
        </tbody>
      </Table>,
    );
    expect(el.querySelector('table')!.className).toContain('table');
    expect(el.querySelector('th')?.textContent).toBe('A');
  });
});

describe('Card, states, code block and key-value list', () => {
  it('renders a card with and without a title', async () => {
    const el = await mount(
      <CardRow aria-label="Cards">
        <Card title="Titled">body</Card>
        <Card>plain</Card>
      </CardRow>,
    );
    const cards = el.querySelectorAll('section');
    expect(cards[0]!.querySelector('h3')?.textContent).toBe('Titled');
    expect(cards[1]!.querySelector('h3')).toBeNull();
  });

  it('gives each state its role', async () => {
    const el = await mount(
      <>
        <EmptyState>none</EmptyState>
        <LoadingState>wait</LoadingState>
        <ErrorState>bad</ErrorState>
        <Notice>note</Notice>
      </>,
    );
    expect(el.querySelector('[role="status"]')?.textContent).toBe('wait');
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('bad');
    expect(el.querySelector('[role="note"]')?.textContent).toBe('note');
    expect(el.querySelector('p:not([role])')?.textContent).toBe('none');
  });

  it('shows code as text and colors a diff without changing it', async () => {
    const diff = '@@ -1 +1 @@\n-old\n+new\n same\n--- a\n+++ b';
    const el = await mount(
      <>
        <CodeBlock data-testid="plain">{'<script>x</script>'}</CodeBlock>
        <CodeBlock diff data-testid="diff">
          {diff}
        </CodeBlock>
      </>,
    );
    expect(el.querySelector('[data-testid="plain"]')?.textContent).toBe('<script>x</script>');
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('[data-testid="diff"]')?.textContent).toBe(diff);
    expect(
      [...el.querySelectorAll('[data-kind]')].map((l) => (l as HTMLElement).dataset.kind),
    ).toEqual(['hunk', 'del', 'add', 'ctx', 'ctx', 'ctx']);
  });

  it('renders label and value pairs as a description list', async () => {
    const el = await mount(
      <KeyValueList
        aria-label="Settings"
        items={[
          { key: 'a', label: 'Access', value: 'read-only' },
          { key: 'b', label: 'Shown', value: 'all' },
        ]}
      />,
    );
    expect([...el.querySelectorAll('dt')].map((t) => t.textContent)).toEqual(['Access', 'Shown']);
    expect([...el.querySelectorAll('dd')].map((t) => t.textContent)).toEqual(['read-only', 'all']);
  });

  it('renders a text field', async () => {
    const el = await mount(<TextField aria-label="Find" />);
    expect(el.querySelector('input')!.className).toContain('field');
  });
});

describe('Radix overlays (keyboard)', () => {
  it('opens a dialog from the keyboard, traps focus inside, closes on Escape and returns focus', async () => {
    const el = await mount(
      <Dialog title="Sure?" description="Really." trigger={<Button>Open</Button>}>
        <Button>inside</Button>
      </Dialog>,
    );
    const trigger = el.querySelector('button')!;
    trigger.focus();
    await click(trigger);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-labelledby')).not.toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dialog.textContent).toContain('Really.');
    await key(dialog, 'Escape');
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('closes a dialog with its Close button', async () => {
    await mount(<Dialog title="T" trigger={<Button>Open</Button>} />);
    await click(document.querySelector('button'));
    const close = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close');
    await click(close!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows a tooltip when the trigger takes keyboard focus', async () => {
    const el = await mount(
      <Tooltip content="A hint">
        <Button>Hover</Button>
      </Tooltip>,
    );
    const b = el.querySelector('button')!;
    await act(async () => {
      b.focus();
      b.dispatchEvent(new FocusEvent('focus'));
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain('A hint'));
  });

  it('opens a menu with the keyboard, moves with arrows and selects with Enter', async () => {
    const onSelect = vi.fn();
    const el = await mount(
      <ActionMenu
        label="Actions"
        trigger={<Button>More</Button>}
        actions={[
          { key: 'a', label: 'First', onSelect: () => undefined },
          { key: 'b', label: 'Second', onSelect, danger: true },
        ]}
      />,
    );
    const trigger = el.querySelector('button')!;
    trigger.focus();
    await key(trigger, 'Enter');
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu).not.toBeNull();
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual(['First', 'Second']);
    await vi.waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    // Radix moves focus after a tick, so press the arrow until the second item has it.
    await vi.waitFor(async () => {
      if (document.activeElement?.textContent !== 'Second')
        await key(document.activeElement!, 'ArrowDown');
      expect(document.activeElement?.textContent).toBe('Second');
    });
    await key(document.activeElement!, 'Enter');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('checks the current choice of a choice menu and reports a new one', async () => {
    function Harness() {
      const [v, setV] = useState('a');
      return (
        <>
          <ChoiceMenu
            label="Pick"
            value={v}
            onValueChange={setV}
            choices={[
              { value: 'a', label: 'Alpha' },
              { value: 'b', label: 'Beta' },
            ]}
            trigger={<Button>Pick</Button>}
          />
          <output>{v}</output>
        </>
      );
    }
    const el = await mount(<Harness />);
    const trigger = el.querySelector('button')!;
    trigger.focus();
    await key(trigger, 'ArrowDown');
    const radios = [...document.querySelectorAll('[role="menuitemradio"]')];
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    await key(radios[1]!, 'Enter');
    expect(el.querySelector('output')?.textContent).toBe('b');
  });
});

describe('ThemeMenu', () => {
  it('follows the system by default, forces a theme when chosen, and remembers it', async () => {
    const el = await mount(<ThemeMenu />);
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    const trigger = el.querySelector('button')!;
    expect(trigger.getAttribute('aria-label')).toBe('Theme: Follow the system');
    trigger.focus();
    await key(trigger, 'Enter');
    const radios = [...document.querySelectorAll('[role="menuitemradio"]')];
    expect(radios.map((r) => r.textContent)).toEqual(['Follow the system', 'Light', 'Dark']);
    await key(radios[2]!, 'Enter');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('ai-sdlc.theme')).toBe('dark');
    expect(trigger.getAttribute('aria-label')).toBe('Theme: Dark');
  });

  it('starts from the stored choice', async () => {
    localStorage.setItem('ai-sdlc.theme', 'light');
    await mount(<ThemeMenu />);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});
