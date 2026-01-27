import { MultiLLMEnsemble, LLMProvider, EnsembleConfig, LLMResponse } from '../index';

// Mock fetch for testing
global.fetch = jest.fn();

describe('MultiLLMEnsemble', () => {
  let ensemble: MultiLLMEnsemble;
  let mockProviders: LLMProvider[];

  beforeEach(() => {
    jest.clearAllMocks();
    
    mockProviders = [
      {
        id: 'openai',
        name: 'OpenAI GPT-4',
        endpoint: 'https://api.openai.com/v1/completions',
        apiKey: 'test-key',
        model: 'gpt-4',
        weight: 1.5,
        privacyCompliant: false
      },
      {
        id: 'anthropic',
        name: 'Anthropic Claude',
        endpoint: 'https://api.anthropic.com/v1/complete',
        apiKey: 'test-key',
        model: 'claude-2',
        weight: 1.2,
        privacyCompliant: false
      },
      {
        id: 'local',
        name: 'Local LLM',
        endpoint: 'http://localhost:8080/validate',
        model: 'local-model',
        weight: 1.0,
        privacyCompliant: true
      }
    ];

    const config: EnsembleConfig = {
      providers: mockProviders,
      consensusThreshold: 0.6,
      timeoutMs: 5000,
      conflictResolution: 'weighted'
    };

    ensemble = new MultiLLMEnsemble(config);
  });

  describe('Privacy Mode', () => {
    it('should filter providers based on privacy settings', () => {
      ensemble.setPrivacyMode(true);
      const activeProviders = ensemble.getActiveProviders();
      
      expect(activeProviders).toHaveLength(1);
      expect(activeProviders[0].id).toBe('local');
    });

    it('should use all providers when privacy mode is off', () => {
      ensemble.setPrivacyMode(false);
      const activeProviders = ensemble.getActiveProviders();
      
      expect(activeProviders).toHaveLength(3);
    });
  });

  describe('Parallel Execution', () => {
    it('should run all providers in parallel', async () => {
      const mockResponses = [
        { issues: [{ line: 1, severity: 'error', message: 'Error from OpenAI' }] },
        { issues: [{ line: 1, severity: 'error', message: 'Error from Anthropic' }] },
        { issues: [{ line: 2, severity: 'warning', message: 'Warning from Local' }] }
      ];

      (global.fetch as jest.Mock).mockImplementation((url) => {
        const index = url.includes('openai') ? 0 : url.includes('anthropic') ? 1 : 2;
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockResponses[index])
        });
      });

      const result = await ensemble.validate('test code');

      expect(global.fetch).toHaveBeenCalledTimes(3);
      expect(result.providerResponses).toHaveLength(3);
    });

    it('should handle provider failures gracefully', async () => {
      (global.fetch as jest.Mock).mockImplementation((url) => {
        if (url.includes('openai')) {
          return Promise.reject(new Error('Provider error'));
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ issues: [] })
        });
      });

      const result = await ensemble.validate('test code');

      expect(result.providerResponses).toHaveLength(3);
      expect(result.providerResponses.find(r => r.providerId === 'openai')?.error).toBeDefined();
    });

    it('should timeout providers that take too long', async () => {
      (global.fetch as jest.Mock).mockImplementation((url) => {
        if (url.includes('openai')) {
          return new Promise((resolve) => setTimeout(resolve, 10000));
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ issues: [] })
        });
      });

      const result = await ensemble.validate('test code');

      const openaiResponse = result.providerResponses.find(r => r.providerId === 'openai');
      expect(openaiResponse?.error).toContain('timed out');
    });
  });

  describe('Conflict Resolution', () => {
    it('should apply weighted consensus for conflicts', async () => {
      const mockResponses = {
        openai: {
          issues: [
            { line: 1, severity: 'error', message: 'Syntax error', rule: 'syntax' }
          ]
        },
        anthropic: {
          issues: [
            { line: 1, severity: 'error', message: 'Syntax error', rule: 'syntax' }
          ]
        },
        local: {
          issues: []
        }
      };

      (global.fetch as jest.Mock).mockImplementation((url) => {
        const provider = url.includes('openai') ? 'openai' : 
                        url.includes('anthropic') ? 'anthropic' : 'local';
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockResponses[provider])
        });
      });

      const result = await ensemble.validate('test code');

      // OpenAI (1.5) + Anthropic (1.2) = 2.7 out of 3.7 total weight = 73%
      // Should include the issue as it's above 60% threshold
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].line).toBe(1);
    });

    it('should handle majority voting resolution', async () => {
      const config: EnsembleConfig = {
        providers: mockProviders,
        conflictResolution: 'majority'
      };
      
      const majorityEnsemble = new MultiLLMEnsemble(config);

      const mockResponses = {
        openai: { issues: [{ line: 1, severity: 'error', message: 'Error' }] },
        anthropic: { issues: [{ line: 1, severity: 'error', message: 'Error' }] },
        local: { issues: [] }
      };

      (global.fetch as jest.Mock).mockImplementation((url) => {
        const provider = url.includes('openai') ? 'openai' : 
                        url.includes('anthropic') ? 'anthropic' : 'local';
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockResponses[provider])
        });
      });

      const result = await majorityEnsemble.validate('test code');

      // 2 out of 3 providers report the issue - majority wins
      expect(result.issues).toHaveLength(1);
    });

    it('should handle unanimous resolution', async () => {
      const config: EnsembleConfig = {
        providers: mockProviders,
        conflictResolution: 'unanimous'
      };
      
      const unanimousEnsemble = new MultiLLMEnsemble(config);

      const mockResponses = {
        openai: { issues: [{ line: 1, severity: 'error', message: 'Error' }] },
        anthropic: { issues: [{ line: 1, severity: 'error', message: 'Error' }] },
        local: { issues: [] }
      };

      (global.fetch as jest.Mock).mockImplementation((url) => {
        const provider = url.includes('openai') ? 'openai' : 
                        url.includes('anthropic') ? 'anthropic' : 'local';
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockResponses[provider])
        });
      });

      const result = await unanimousEnsemble.validate('test code');

      // Not unanimous - should not include the issue
      expect(result.issues).toHaveLength(0);
      expect(result.conflicts).toBeDefined();
      expect(result.conflicts).toHaveLength(1);
    });
  });

  describe('Confidence Scoring', () => {
    it('should calculate weighted confidence scores', async () => {
      const mockResponses = {
        openai: {
          issues: [{ line: 1, severity: 'error', message: 'Error' }],
          confidence: 0.9
        },
        anthropic: {
          issues: [{ line: 2, severity: 'warning', message: 'Warning' }],
          confidence: 0.8
        },
        local: {
          issues: [],
          confidence: 1.0
        }
      };

      (global.fetch as jest.Mock).mockImplementation((url) => {
        const provider = url.includes('openai') ? 'openai' : 
                        url.includes('anthropic') ? 'anthropic' : 'local';
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockResponses[provider])
        });
      });

      const result = await ensemble.validate('test code');

      // Weighted confidence: (0.9*1.5 + 0.8*1.2 + 1.0*1.0) / (1.5 + 1.2 + 1.0)
      // = (1.35 + 0.96 + 1.0) / 3.7 = 3.31 / 3.7 ≈ 0.894
      expect(result.confidence).toBeCloseTo(0.894, 2);
    });
  });

  describe('Error Handling', () => {
    it('should throw error when all providers fail', async () => {
      (global.fetch as jest.Mock).mockRejectedValue(new Error('Network error'));

      await expect(ensemble.validate('test code')).rejects.toThrow('All providers failed');
    });

    it('should throw error when no providers are available', async () => {
      ensemble.setPrivacyMode(true);
      // Update all providers to not be privacy compliant
      mockProviders.forEach(p => p.privacyCompliant = false);
      
      const emptyConfig: EnsembleConfig = {
        providers: mockProviders,
        privacyMode: true
      };
      
      const emptyEnsemble = new MultiLLMEnsemble(emptyConfig);

      await expect(emptyEnsemble.validate('test code')).rejects.toThrow('No active providers');
    });
  });

  describe('Retry Logic', () => {
    it('should retry failed requests with exponential backoff', async () => {
      let attemptCount = 0;
      
      (global.fetch as jest.Mock).mockImplementation((url) => {
        if (url.includes('openai')) {
          attemptCount++;
          if (attemptCount < 2) {
            return Promise.reject(new Error('Temporary failure'));
          }
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ issues: [] })
          });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ issues: [] })
        });
      });

      const result = await ensemble.validate('test code');

      expect(attemptCount).toBe(2);
      expect(result.providerResponses.find(r => r.providerId === 'openai')?.error).toBeUndefined();
    });
  });
});
