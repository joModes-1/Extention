import React, { useState, useEffect } from 'react';
import axios from 'axios';

const UserProfile = ({ userId }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    fetchUser();
  }, [userId]);

  const fetchUser = async () => {
    try {
      const response = await axios.get(`/api/users/${userId}`);
      setUser(response.data);
      setLoading(false);
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  const handleUpdateProfile = () => {
    if (user) {
      setUser({ ...user, name: 'Updated Name' });
    }
  };

  if (loading) {
    return <div>Loading...</div>;
  }

  if (error) {
    return <div>Error: {error}</div>;
  }

  if (user && user.id === userId) {
    return (
      <div>
        {user.posts.map((post, index) => (
          <div key={index}>{post.title}</div>
        ))}
        
        <button onClick={handleUpdateProfile}>
          Update Profile
        </button>
        
        <div>{user.bio}</div>
      </div>
    );
  }

  return <div>User not found</div>;
};

export default UserProfile;