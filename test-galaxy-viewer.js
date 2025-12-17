import React from 'react'

export default function GalaxyViewer() {
  // forgot to import useState and useEffect
  const [planet, setPlanet] = useState('Mars')
  
  // invalid JSX — missing return parentheses
  return <div>
    <h1>Exploring {planet}</h1>
    <button onClick={() => setPlanet('Jupiter')}>Go to Jupiter</button>
  // forgot closing </div> and has unreachable code
  console.log('This code is after return — illegal')
}
