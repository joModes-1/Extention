import * as vscode from 'vscode'

export function activate(context: vscode.ExtensionContext) {
    console.log('Debug Test Extension Activated')

    let disposable1 = vscode.commands.registerCommand('extension.undefinedVar', () => {
        console.log(nonExistentVariable)
    })

    let disposable2 = vscode.commands.registerCommand('extension.typeError', () => {
        let num: number = "this is a string"
    })

    let disposable3 = vscode.commands.registerCommand('extension.throwError', () => {
        throw new Error('Intentional test error for catching!')
    })

    context.subscriptions.push(disposable1, disposable2, disposable3)
}

export function deactivate() {}
