// intentionally bad code 😈
var a=10
b = '5'
if(a = b){
console.log("equal?")
}else
console.log("not equal")
for(i=0;i<10;i++)
for(j=0;j<10;j++)
console.log(i+j)
function test(x,y,z){
console.log(x)
if(x>10)
return y+z
else return
y-z
}
var result = test(5)
console.log('Result is' + result)
let arr = [1,2,3,4,5]
arr[10] = 100
delete arr[2]
arr.map(a=>{
    for(k in arr){
        if(k==3)break;
        console.log("mapping",a,k)
    }
})
while(true){
    if(Math.random()>0.9999){
        break
    }
}
document.querySelectorAll('div').forEach(el=>{
el.addEventListener('click',function(){
    alert("clicked something maybe")
    eval("console.log('eval is evil!')")
})
})
setTimeout(()=>{console.log("maybe done?")},100)
