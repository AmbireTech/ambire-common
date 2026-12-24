import { DecodedError, ErrorHandler, ErrorType } from '../types'

const getErrorMessage = (error: any): string => error?.error?.message ?? error?.message ?? ''

class BundlerErrorHandler implements ErrorHandler {
  public matches(data: string, error: any) {
    const message = getErrorMessage(error)

    return (
      message.includes('UserOperation reverted during simulation with reason:') ||
      message.includes('pimlico_getUserOperationGasPrice') ||
      message.includes('UserOperation failed validation with reason:') ||
      message.includes('UserOperation reverted with reason:')
    )
  }

  public handle(data: string, error: any): DecodedError {
    const message = getErrorMessage(error)
    let reason = ''

    if (message.includes('pimlico_getUserOperationGasPrice')) {
      reason = 'pimlico_getUserOperationGasPrice'
    } else {
      const userOperationSimulationRegex =
        /UserOperation reverted during simulation with reason:\s*/i
      const userOperationValidationRegex = /UserOperation failed validation with reason:\s*/i
      const userOperationRevertedRegex = /UserOperation reverted with reason:\s*/i
      const regexes = [
        userOperationSimulationRegex,
        userOperationValidationRegex,
        userOperationRevertedRegex
      ]

      for (const regex of regexes) {
        if (regex.test(message)) {
          const EntryPointErrorCode = /AA[0-9]{1,2}\s?/
          reason = message.replace(regex, '')
          // Remove error codes like AA1, AA2, etc. and the space after them
          reason = reason.replace(EntryPointErrorCode, '')
          break
        }
      }
    }

    return {
      type: ErrorType.BundlerError,
      reason,
      data: reason
    }
  }
}

export default BundlerErrorHandler
