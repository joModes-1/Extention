import { Navigate } from 'react-router';

// Repositories page has been merged into the home page.
export default function RepositoriesPage() {
  return <Navigate to="/" replace />;
}
