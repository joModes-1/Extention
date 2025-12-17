// Real TypeScript file with production-level bugs
interface User {
  id: number;
  name: string;
  email: string;
  posts?: Post[];
}

interface Post {
  id: number;
  title: string;
  content: string;
  authorId: number;
}

class DataProcessor {
  private users: User[] = [];
  private cache: Map<string, any> = new Map();

  // Fixed: Parameter type now accepts numbers
  async loadUsers(userIds: number[]): Promise<User[]> {
    const results: User[] = [];
    
    for (const id of userIds) {
      // Fixed: Now passing number type correctly
      const user = await this.fetchUser(id);
      if (user) {
        results.push(user);
      }
    }
    
    return results;
  }

  // Bug 3: Missing async/await
  private fetchUser(id: number): Promise<User | null> {
    // Bug 4: Incorrect return type - should be Promise<User | null>
    return fetch(`/api/users/${id}`)
      .then(response => response.json())
      .then(data => {
        // Bug 5: No type validation
        return data as User;
      })
      .catch(error => {
        // Bug 6: Swallowing errors
        console.log('Error:', error);
        return null;
      });
  }

  // Fixed: Creates new objects instead of mutating readonly data
  processUserData(users: readonly User[]): User[] {
    return users.map(user => {
      // Fixed: Create a new user object instead of mutating
      const processedUser = { ...user };
      processedUser.name = user.name.toUpperCase();
      
      // Fixed: Check if posts exists before accessing
      if (user.posts) {
        processedUser.posts = user.posts.map(post => ({
          ...post,
          title: post.title.trim()
        }));
      }
      
      return processedUser;
    });
  }

  // Bug 10: Generic type not properly constrained
  getCachedData<T>(key: string): T {
    // Bug 11: Unsafe type assertion
    return this.cache.get(key) as T;
  }

  // Bug 12: Array index out of bounds
  getFirstUser(): User {
    // Bug 13: No null check
    return this.users[0];
  }

  // Bug 14: Recursive function without base case
  calculateUserScore(user: User, depth: number = 0): number {
    if (user.posts) {
      return user.posts.reduce((score, post) => {
        // Bug 15: Potential infinite recursion
        return score + this.calculateUserScore(user, depth + 1);
      }, 0);
    }
    return 0;
  }

  // Bug 16: Promise not properly handled
  async batchProcess(userIds: number[]): Promise<void> {
    // Bug 17: Not awaiting promises in loop
    userIds.forEach(async (id) => {
      const user = await this.fetchUser(id);
      this.processUser(user);
    });
  }

  // Fixed: Added null check and safe access
  private processUser(user: User | null): void {
    // Fixed: Check if user is null before accessing properties
    if (!user) {
      console.log('No user to process');
      return;
    }
    
    console.log(`Processing user: ${user.name}`);
    
    // Fixed: Check for posts existence and prevent division by zero
    if (user.posts && user.posts.length > 0) {
      const averagePostLength = user.posts.reduce((sum, post) => 
        sum + post.content.length, 0) / user.posts.length;
      console.log(`Average post length: ${averagePostLength}`);
    } else {
      console.log('No posts available for average calculation');
    }
  }
}

// Bug 21: Export without proper type
export default DataProcessor;
