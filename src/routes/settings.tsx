import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { Moon, Bell, Shield, Trash2, Key, Check, Loader2 } from 'lucide-react';
import { useTheme } from '@/contexts/theme-context';
import { apiClient } from '@/lib/api-client';

export default function Settings() {
  const { theme, setTheme } = useTheme();
  const [notifications, setNotifications] = useState(true);
  const [autoScan, setAutoScan] = useState(false);
  
  // API Configuration state
  const [apiProvider, setApiProvider] = useState('openrouter');
  const [apiKey, setApiKey] = useState('');
  const [apiModel, setApiModel] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [apiStatus, setApiStatus] = useState<{ valid: boolean; message: string } | null>(null);

  // Load current API settings on mount
  useEffect(() => {
    loadApiSettings();
  }, []);

  const loadApiSettings = async () => {
    setIsLoading(true);
    try {
      const response = await apiClient.getCodeReviewSettings();
      if (response.success && response.data) {
        setApiProvider(response.data.apiProvider || 'openrouter');
        setApiModel(response.data.apiModel || '');
        setApiStatus({ 
          valid: response.data.apiKeyConfigured, 
          message: response.data.apiKeyConfigured ? 'API key configured' : 'No API key configured' 
        });
      }
    } catch (error) {
      console.error('Failed to load API settings:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveApiConfig = async () => {
    if (!apiProvider || !apiKey) {
      toast.error('Please provide both API provider and key');
      return;
    }

    setIsSaving(true);
    try {
      const response = await apiClient.configureApi(apiProvider, apiKey, apiModel);
      if (response.success) {
        toast.success('API configuration saved');
        setApiKey(''); // Clear the input for security
        // Validate the configuration
        const validateResponse = await apiClient.validateApi();
        if (validateResponse.success && validateResponse.data) {
          setApiStatus({ 
            valid: validateResponse.data.valid, 
            message: validateResponse.data.message 
          });
        }
      } else {
        toast.error(response.message || 'Failed to save API configuration');
      }
    } catch (error) {
      toast.error('Failed to save API configuration');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearCache = () => {
    localStorage.removeItem('villa_review_cache');
    toast.success('Cache cleared successfully');
  };

  return (
    <div className="min-h-screen p-8 bg-bg-3">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <h1 className="text-3xl font-bold text-text-primary">Settings</h1>
          <p className="text-text-secondary mt-1">Manage your preferences and account</p>
        </div>

        <Card className="bg-bg-2 border-border-primary">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Key className="h-5 w-5" />
              AI API Configuration
            </CardTitle>
            <CardDescription>Configure your AI provider for code validation</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {apiStatus && (
              <div className={`flex items-center gap-2 text-sm ${apiStatus.valid ? 'text-green-500' : 'text-yellow-500'}`}>
                {apiStatus.valid ? <Check className="h-4 w-4" /> : <Loader2 className="h-4 w-4" />}
                {apiStatus.message}
              </div>
            )}
            
            <div className="space-y-2">
              <Label>API Provider</Label>
              <select 
                className="w-full rounded-md border border-border-primary bg-bg-3 px-3 py-2 text-sm"
                value={apiProvider}
                onChange={(e) => setApiProvider(e.target.value)}
                disabled={isLoading}
              >
                <option value="openrouter">OpenRouter</option>
                <option value="anthropic">Anthropic</option>
                <option value="openai">OpenAI</option>
                <option value="deepseek">DeepSeek</option>
                <option value="gemini">Gemini</option>
              </select>
            </div>

            <div className="space-y-2">
              <Label>API Key</Label>
              <Input
                type="password"
                placeholder="Enter your API key"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="bg-bg-3 border-border-primary"
                disabled={isLoading}
              />
              <p className="text-xs text-text-secondary">
                Your API key is stored securely and only used for code validation.
              </p>
            </div>

            <div className="space-y-2">
              <Label>Model</Label>
              <Input
                placeholder="e.g., deepseek/deepseek-chat:free"
                value={apiModel}
                onChange={(e) => setApiModel(e.target.value)}
                className="bg-bg-3 border-border-primary"
                disabled={isLoading}
              />
              <p className="text-xs text-text-secondary">
                {apiProvider === 'openrouter'
                  ? 'OpenRouter model in vendor/model format. Free: deepseek/deepseek-chat:free, meta-llama/llama-3.3-70b-instruct:free. Paid: anthropic/claude-sonnet-4.5, deepseek/deepseek-chat.'
                  : 'Model ID for the selected provider (e.g., claude-sonnet-4-5, gpt-4o, deepseek-chat).'}
              </p>
            </div>

            <Button 
              onClick={handleSaveApiConfig} 
              disabled={isSaving || isLoading || !apiKey}
              className="w-full"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save API Configuration'
              )}
            </Button>
          </CardContent>
        </Card>

        <Card className="bg-bg-2 border-border-primary">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Moon className="h-5 w-5" />
              Appearance
            </CardTitle>
            <CardDescription>Customize the look and feel of the app</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Theme</Label>
                <p className="text-sm text-text-secondary">
                  Current: {theme === 'system' ? 'System default' : theme}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant={theme === 'light' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setTheme('light')}
                >
                  Light
                </Button>
                <Button
                  variant={theme === 'dark' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setTheme('dark')}
                >
                  Dark
                </Button>
                <Button
                  variant={theme === 'system' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setTheme('system')}
                >
                  System
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-bg-2 border-border-primary">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5" />
              Notifications
            </CardTitle>
            <CardDescription>Configure how you want to be notified</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Enable Notifications</Label>
                <p className="text-sm text-text-secondary">
                  Get notified when reviews are complete
                </p>
              </div>
              <Switch
                checked={notifications}
                onCheckedChange={setNotifications}
              />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-bg-2 border-border-primary">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" />
              Review Preferences
            </CardTitle>
            <CardDescription>Customize your code review experience</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Auto-scan on Upload</Label>
                <p className="text-sm text-text-secondary">
                  Automatically start review when uploading a repository
                </p>
              </div>
              <Switch
                checked={autoScan}
                onCheckedChange={setAutoScan}
              />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-bg-2 border-border-primary">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Trash2 className="h-5 w-5" />
              Data Management
            </CardTitle>
            <CardDescription>Manage your local data</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Clear Review Cache</Label>
                <p className="text-sm text-text-secondary">
                  Remove cached review results
                </p>
              </div>
              <Button variant="outline" onClick={handleClearCache}>
                Clear Cache
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
