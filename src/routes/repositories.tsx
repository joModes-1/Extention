import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Github, Upload, Trash2, ExternalLink, FolderGit2, Search, Code2 } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';

interface Repository {
  id: string;
  name: string;
  url?: string;
  path: string;
  createdAt: string;
  updatedAt: string;
  fileCount: number;
  language?: string;
}

export default function RepositoriesPage() {
  const navigate = useNavigate();
  const [repos, setRepos] = useState<Repository[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneName, setCloneName] = useState('');
  const [isCloning, setIsCloning] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchRepos = async () => {
    try {
      const response = await apiClient.listRepos();
      if (response.success && response.data) {
        setRepos(response.data.repositories || []);
      }
    } catch (error) {
      toast.error('Failed to load repositories');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRepos();
  }, []);

  const handleClone = async () => {
    if (!cloneUrl) return;
    
    // Parse GitHub URL to get owner/repo
    const match = cloneUrl.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (!match) {
      toast.error('Invalid GitHub URL. Use format: https://github.com/owner/repo');
      return;
    }
    
    const [, owner, repo] = match;
    
    setIsCloning(true);
    try {
      const response = await apiClient.cloneRepo(owner, repo, 'main');
      if (response.success && response.data) {
        toast.success('Repository clone started');
        setCloneUrl('');
        setCloneName('');
        // Navigate to review page with the new repo
        navigate(`/review/${response.data.repoId}`);
      } else {
        toast.error(response.message || 'Failed to clone repository');
      }
    } catch (error: any) {
      console.error('Clone error:', error);
      toast.error(error?.message || 'Failed to clone repository');
    } finally {
      setIsCloning(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const response = await apiClient.deleteRepo(id);
      if (response.success) {
        toast.success('Repository deleted');
        fetchRepos();
      } else {
        toast.error('Failed to delete repository');
      }
    } catch (error) {
      toast.error('Failed to delete repository');
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await apiClient.uploadRepo(formData);
      if (response.success && response.data) {
        toast.success('Repository uploaded successfully');
        // Navigate to review page with the new repo
        navigate(`/review/${response.data.id}`);
      } else {
        toast.error(response.message || 'Failed to upload repository');
      }
    } catch (error) {
      toast.error('Failed to upload repository');
    }
  };

  const filteredRepos = repos.filter(repo =>
    repo.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (isLoading) {
    return (
      <div className="min-h-screen p-8 bg-bg-3">
        <div className="max-w-6xl mx-auto">
          <p className="text-text-secondary">Loading repositories...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-8 bg-bg-3">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold text-text-primary">Repositories</h1>
            <p className="text-text-secondary mt-1">
              Manage and review your code repositories
            </p>
          </div>
          
          <div className="flex gap-2">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline">
                  <Github className="mr-2 h-4 w-4" />
                  Clone from GitHub
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Clone Repository</DialogTitle>
                  <DialogDescription>
                    Enter a GitHub repository URL to clone
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Repository URL</label>
                    <Input
                      placeholder="https://github.com/username/repo.git"
                      value={cloneUrl}
                      onChange={(e) => setCloneUrl(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Name (optional)</label>
                    <Input
                      placeholder="my-project"
                      value={cloneName}
                      onChange={(e) => setCloneName(e.target.value)}
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button onClick={handleClone} disabled={isCloning || !cloneUrl}>
                    {isCloning ? 'Cloning...' : 'Clone Repository'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <div className="relative">
              <Input
                type="file"
                accept=".zip"
                onChange={handleUpload}
                className="hidden"
                id="repo-upload"
              />
              <Button 
                variant="outline"
                onClick={() => document.getElementById('repo-upload')?.click()}
              >
                <Upload className="mr-2 h-4 w-4" />
                Upload ZIP
              </Button>
            </div>
          </div>
        </div>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-tertiary" />
          <Input
            placeholder="Search repositories..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>

        {filteredRepos.length === 0 ? (
          <Card className="bg-bg-2 border-border-primary">
            <CardContent className="p-12 text-center">
              <FolderGit2 className="h-12 w-12 text-text-tertiary mx-auto mb-4" />
              <p className="text-text-secondary">
                {searchQuery ? 'No repositories match your search' : 'No repositories yet'}
              </p>
              <p className="text-text-tertiary text-sm mt-1">
                {searchQuery ? 'Try a different search term' : 'Clone or upload a repository to get started'}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {filteredRepos.map((repo) => (
              <Card key={repo.id} className="bg-bg-2 border-border-primary hover:border-brand-primary/50 transition-colors">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-brand-primary/10 rounded-lg">
                        <Code2 className="h-5 w-5 text-brand-primary" />
                      </div>
                      <div>
                        <h3 className="font-semibold text-text-primary">{repo.name}</h3>
                        <p className="text-sm text-text-secondary">
                          {repo.fileCount} files • Updated {format(new Date(repo.updatedAt), 'MMM d, yyyy')}
                          {repo.language && ` • ${repo.language}`}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {repo.url && (
                        <Button 
                          variant="ghost" 
                          size="icon"
                          onClick={() => window.open(repo.url, '_blank')}
                        >
                          <ExternalLink className="h-4 w-4" />
                        </Button>
                      )}
                      <Button 
                        variant="ghost" 
                        size="icon"
                        onClick={() => navigate(`/review/${repo.id}`)}
                      >
                        <Code2 className="h-4 w-4" />
                      </Button>
                      <Button 
                        variant="ghost" 
                        size="icon"
                        onClick={() => handleDelete(repo.id)}
                      >
                        <Trash2 className="h-4 w-4 text-danger" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
