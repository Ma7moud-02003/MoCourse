import { publicIdFromUrl } from './cloudinary-public-id';

describe('publicIdFromUrl', () => {
  it('reads the id out of an uploaded avatar URL', () => {
    expect(
      publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/v1712345678/user/avatars/abc123.jpg'),
    ).toBe('user/avatars/abc123');
  });

  it('works without a version segment', () => {
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/user/avatars/abc123.png')).toBe(
      'user/avatars/abc123',
    );
  });

  it('keeps dots that are part of the name and drops only the format', () => {
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/v1/user/avatars/me.2026.jpeg')).toBe(
      'user/avatars/me.2026',
    );
  });

  it('handles a raw upload (PDFs are stored that way)', () => {
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/raw/upload/v1712345678/course/files/notes.pdf')).toBe(
      'course/files/notes',
    );
  });

  it('ignores a query string and a fragment', () => {
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/v1/user/avatars/abc.png?x=1#y')).toBe(
      'user/avatars/abc',
    );
  });

  it('returns null for the dicebear default avatars', () => {
    expect(publicIdFromUrl('https://api.dicebear.com/9.x/initials/svg?seed=Student')).toBeNull();
  });

  it('returns null for an empty or missing value', () => {
    expect(publicIdFromUrl(null)).toBeNull();
    expect(publicIdFromUrl(undefined)).toBeNull();
    expect(publicIdFromUrl('')).toBeNull();
    expect(publicIdFromUrl('   ')).toBeNull();
  });

  it('returns null for something that is not a URL', () => {
    expect(publicIdFromUrl('user/avatars/abc123')).toBeNull();
  });

  it('refuses a transformed URL instead of guessing the id', () => {
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/w_200/user/avatars/abc.jpg')).toBeNull();
  });
});
