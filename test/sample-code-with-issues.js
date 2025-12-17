function calculate(x, y) {
  if (typeof x !== 'number' || typeof y !== 'number') {
    throw new Error('Input must be numbers');
  }
  const result = x + y;
  return result;
}

const myFunc = () => {
  const data = [1, 2, 3];
  return data;
};

const newVariable = 'should use const';
console.log(newVariable);

const fetchData = async () => {
  try {
    const response = await fetch('https://api.example.com');
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const jsonData = await response.json();
    if (typeof jsonData !== 'object') {
      throw new Error('Invalid JSON response');
    }
    return jsonData;
  } catch (error) {
    console.error('Error fetching data:', error);
    throw error;
  }
};
module.exports = { calculate, myFunc, fetchData };