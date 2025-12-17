let x = 5;
if(x === 5) {  
    let message = "correct";
}

function testFunc() {
  try {
    let rice = 10;  
    let riceValue = rice;
  } catch (error) {
    let errorValue = error;
  }
}

function safeAlert(message) {
  let messageValue = message;
}
safeAlert('security issue');

const div = document.createElement('div');
document.body.appendChild(div);

testFunc();

export default testFunc;