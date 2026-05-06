import { redirect } from 'next/navigation';

export default function RegisterPage({
  searchParams
}: {
  searchParams: { [key: string]: string | string[] | undefined };
}) {
  const params = new URLSearchParams();
  Object.entries(searchParams).forEach(([key, value]) => {
    if (typeof value === 'string') {
      params.set(key, value);
    }
  });
  const queryString = params.toString();
  redirect(`/signup${queryString ? '?' + queryString : ''}`);
}
