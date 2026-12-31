import { useState, useEffect } from 'react';
import { Dashboard } from './components/dashboard/Dashboard';
import { getUserProfile, saveUserProfile, type UserProfile } from './utils/storage';

export function App() {
  const [userProfile, setUserProfile] = useState<UserProfile>(getUserProfile);

  useEffect(() => {
    const profile = getUserProfile();
    setUserProfile(profile);
  }, []);

  const handleUpdateOwnerIgn = (newIgn: string) => {
    const updated = saveUserProfile({ ownerIgn: newIgn });
    setUserProfile(updated);
  };

  return (
    <Dashboard
      userProfile={userProfile}
      onUpdateOwnerIgn={handleUpdateOwnerIgn}
    />
  );
}

export default App;
