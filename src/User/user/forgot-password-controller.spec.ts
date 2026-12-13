import { UserController } from './user.controller';

describe('UserController.forgotPassword', () => {
  it('forwards identifier from the current forgot-password form', async () => {
    const userService: any = { forgotPassword: jest.fn().mockResolvedValue({ message: 'ok' }) };
    const controller = new UserController(userService);

    await controller.forgotPassword({ identifier: 'teacher@example.test' } as any);

    expect(userService.forgotPassword).toHaveBeenCalledWith('teacher@example.test');
  });

  it('continues to accept the legacy email field', async () => {
    const userService: any = { forgotPassword: jest.fn().mockResolvedValue({ message: 'ok' }) };
    const controller = new UserController(userService);

    await controller.forgotPassword({ email: 'teacher@example.test' } as any);

    expect(userService.forgotPassword).toHaveBeenCalledWith('teacher@example.test');
  });
});
