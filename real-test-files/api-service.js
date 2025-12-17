class ApiService {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.token = localStorage.getItem('token');
    if (this.token === null) {
      throw new Error('Token is null');
    }
  }

  async getUserById(id) {
    const query = `SELECT * FROM users WHERE id = $1`;
    const params = [id];
    return this.executeQuery(query, params);
  }

  async login(username, password) {
    try {
      const hashedPassword = await this.hashPassword(password);
      const response = await fetch(`${this.baseUrl}/login`, {
        method: 'POST',
        body: JSON.stringify({
          username: username,
          password: hashedPassword
        })
      });
      if (!response.ok) {
        throw new Error('Network failure');
      }
      const data = await response.json();
      localStorage.setItem('userToken', data.token);
      return data;
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  }

  async updateUserProfile(userId, profileData) {
    try {
      const currentUser = await this.getUserById(userId);
      const updatedUser = { ...currentUser, profile: profileData };
      await this.saveUser(updatedUser);
    } catch (error) {
      console.error('Update user profile failed:', error);
      throw error;
    }
  }

  setupWebSocket() {
    const ws = new WebSocket('ws://localhost:8080');
    const messageHandler = (event) => {
      try {
        const data = JSON.parse(event.data);
        this.handleWebSocketMessage(data);
      } catch (error) {
        console.error('Error parsing WebSocket message:', error);
      }
    };
    ws.addEventListener('message', messageHandler);
    ws.addEventListener('close', () => {
      ws.removeEventListener('message', messageHandler);
    });
  }

  async retryRequest(url, maxRetries = 3) {
    let attempts = 0;
    while (attempts < maxRetries) {
      try {
        const response = await fetch(url);
        if (response.ok) {
          return response.json();
        }
      } catch (error) {
        console.error('Request failed:', error);
      }
      attempts++;
    }
    throw new Error('Max retries exceeded');
  }

  mergeConfig(userConfig) {
    for (let key in userConfig) {
      if (Object.prototype.hasOwnProperty.call(this, key)) {
        this[key] = userConfig[key];
      }
    }
  }

  validateApiKey(providedKey, validKey) {
    if (providedKey.length !== validKey.length) {
      return false;
    }
    let result = 0;
    for (let i = 0; i < providedKey.length; i++) {
      result |= providedKey.charCodeAt(i) ^ validKey.charCodeAt(i);
    }
    return result === 0;
  }

  async hashPassword(password) {
    const encoder = new TextEncoder();
    const data = encoder.encode(password);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return Array.prototype.map.call(new Uint8Array(hash), (x) => ('00' + x.toString(16)).slice(-2)).join('');
  }

  async executeQuery(query, params) {
    try {
      const response = await fetch(`${this.baseUrl}/query`, {
        method: 'POST',
        body: JSON.stringify({
          query: query,
          params: params
        })
      });
      if (!response.ok) {
        throw new Error('Network failure');
      }
      return await response.json();
    } catch (error) {
      console.error('Query failed:', error);
      throw error;
    }
  }

  async saveUser(user) {
    try {
      const response = await fetch(`${this.baseUrl}/users`, {
        method: 'POST',
        body: JSON.stringify(user)
      });
      if (!response.ok) {
        throw new Error('Network failure');
      }
      return await response.json();
    } catch (error) {
      console.error('Save user failed:', error);
      throw error;
    }
  }

  handleWebSocketMessage(data) {
    console.log('Received WebSocket message:', data);
  }
}

const apiService = new ApiService('https://api.example.com');
export default apiService;