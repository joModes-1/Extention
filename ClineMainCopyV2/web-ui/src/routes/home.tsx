import { useNavigate } from 'react-router';
import { useAuth } from '@/contexts/auth-context';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Code2, FolderGit2, Sparkles, Zap } from 'lucide-react';

export default function Home() {
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuth();

  return (
    <div className="min-h-screen bg-bg-3">
      {/* Hero Section */}
      <section className="py-20 px-4">
        <div className="max-w-4xl mx-auto text-center space-y-8">
          <div className="flex justify-center mb-6">
            <div className="p-4 bg-brand-primary/10 rounded-2xl">
              <Code2 className="h-12 w-12 text-brand-primary" />
            </div>
          </div>
          
          <h1 className="text-5xl font-bold text-text-primary">
            Villa Code Reviewer
          </h1>
          
          <p className="text-xl text-text-secondary max-w-2xl mx-auto">
            AI-powered code review with full file context editing. 
            Review, analyze, and improve your code with intelligent suggestions.
          </p>

          <div className="flex gap-4 justify-center pt-4">
            {isAuthenticated ? (
              <Button 
                size="lg" 
                onClick={() => navigate('/repositories')}
                className="gap-2"
              >
                <FolderGit2 className="h-5 w-5" />
                View Repositories
              </Button>
            ) : (
              <Button 
                size="lg" 
                onClick={() => navigate('/login')}
                className="gap-2"
              >
                <Sparkles className="h-5 w-5" />
                Get Started
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section className="py-16 px-4 bg-bg-2">
        <div className="max-w-5xl mx-auto">
          <h2 className="text-3xl font-bold text-center mb-12 text-text-primary">
            Powerful Code Review Features
          </h2>
          
          <div className="grid md:grid-cols-3 gap-6">
            <Card className="bg-bg-3 border-border-primary">
              <CardHeader>
                <Zap className="h-8 w-8 text-brand-primary mb-2" />
                <CardTitle>AI-Powered Analysis</CardTitle>
                <CardDescription>
                  Get intelligent code review suggestions powered by advanced AI models
                </CardDescription>
              </CardHeader>
            </Card>

            <Card className="bg-bg-3 border-border-primary">
              <CardHeader>
                <FolderGit2 className="h-8 w-8 text-brand-primary mb-2" />
                <CardTitle>Repository Scanning</CardTitle>
                <CardDescription>
                  Scan entire repositories or review individual files with full context
                </CardDescription>
              </CardHeader>
            </Card>

            <Card className="bg-bg-3 border-border-primary">
              <CardHeader>
                <Code2 className="h-8 w-8 text-brand-primary mb-2" />
                <CardTitle>Auto-Fix Suggestions</CardTitle>
                <CardDescription>
                  Apply AI-suggested fixes directly to your codebase
                </CardDescription>
              </CardHeader>
            </Card>
          </div>
        </div>
      </section>

      {/* Stats Section */}
      {isAuthenticated && user && (
        <section className="py-12 px-4">
          <div className="max-w-4xl mx-auto">
            <Card className="bg-bg-2 border-border-primary">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-text-secondary">Welcome back,</p>
                    <p className="text-xl font-semibold text-text-primary">{user.displayName || user.email}</p>
                  </div>
                  <Button onClick={() => navigate('/repositories')}>
                    Start Reviewing
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>
      )}
    </div>
  );
}
