import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { useAction } from './data';

it('shows a change made while the first list request is still loading', async () => {
  const replies: ((v: string) => void)[] = [];
  function Page() {
    const list = useQuery({ queryKey: ['files'], queryFn: () => new Promise<string>((r) => replies.push(r)) });
    const upload = useAction(async () => {}, ['files']);
    return (
      <>
        <button onClick={() => upload.mutate(undefined)}>Upload</button>
        <p>{list.data}</p>
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByText('Upload'));
  await expect.poll(() => replies.length).toBe(2);
  replies[1]!('with the new file');
  replies[0]!('empty');
  await screen.findByText('with the new file');
});
