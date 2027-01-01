'use strict';

function isoDate(value) {
  return value ? new Date(value).toISOString() : null;
}

function memberToApi(member) {
  if (!member) return null;
  return {
    id: member.libraryId,
    name: member.name,
    email: member.email,
    role: member.role,
    membership_number: member.membershipNumber,
    phone: member.phone || null,
    status: member.status,
    created_at: isoDate(member.createdAt),
    updated_at: isoDate(member.updatedAt),
  };
}

function bookToApi(book) {
  if (!book) return null;
  return {
    id: book.libraryId,
    mongoId: String(book._id),
    isbn: book.isbn,
    title: book.title,
    author: book.author,
    genre: book.genre,
    publicationYear: book.publicationYear,
    publication_year: book.publicationYear,
    publisher: book.publisher || book.editionInfo?.publisher || 'Unknown Publisher',
    description: book.description || '',
    totalCopies: book.totalCopies,
    total_copies: book.totalCopies,
    availableCopies: book.availableCopies,
    available_copies: book.availableCopies,
    popularityScore: book.popularityScore,
    times_borrowed: book.timesBorrowed ?? book.popularityScore,
    tags: book.tags || [],
    editionInfo: book.editionInfo || {},
    ratingsSummary: book.ratingsSummary || {},
    created_at: isoDate(book.createdAt),
    updated_at: isoDate(book.updatedAt),
  };
}

function copyToApi(copy, book = null) {
  if (!copy) return null;
  return {
    id: copy.libraryId,
    book_id: copy.bookId,
    barcode: copy.barcode,
    condition: copy.condition,
    status: copy.status,
    shelf_location: copy.shelfLocation,
    created_at: isoDate(copy.createdAt),
    updated_at: isoDate(copy.updatedAt),
    ...(book ? {
      isbn: book.isbn,
      title: book.title,
      author: book.author,
      book_title: book.title,
      book_author: book.author,
      genre: book.genre,
    } : {}),
  };
}

function loanToApi(loan, { book, copy, member, issuer } = {}) {
  if (!loan) return null;
  return {
    id: loan.libraryId,
    copy_id: loan.copyId,
    book_id: loan.bookId,
    member_id: loan.memberId,
    issued_by: loan.issuedById,
    issued_at: isoDate(loan.issuedAt),
    due_date: isoDate(loan.dueDate),
    returned_at: isoDate(loan.returnedAt),
    renewals_count: loan.renewalsCount,
    status: loan.status,
    ...(book ? { isbn: book.isbn, book_title: book.title, book_author: book.author } : {}),
    ...(copy ? { copy_barcode: copy.barcode, shelf_location: copy.shelfLocation } : {}),
    ...(member ? {
      member_name: member.name,
      member_email: member.email,
      membership_number: member.membershipNumber,
    } : {}),
    ...(issuer ? { issued_by_name: issuer.name } : {}),
  };
}

function reservationToApi(reservation, { book, member } = {}) {
  if (!reservation) return null;
  return {
    id: reservation.libraryId,
    book_id: reservation.bookId,
    member_id: reservation.memberId,
    reserved_at: isoDate(reservation.reservedAt),
    expires_at: isoDate(reservation.expiresAt),
    status: reservation.status,
    notes: reservation.notes || '',
    ...(book ? {
      isbn: book.isbn,
      book_title: book.title,
      book_author: book.author,
      available_copies: book.availableCopies,
    } : {}),
    ...(member ? {
      member_name: member.name,
      member_email: member.email,
      membership_number: member.membershipNumber,
    } : {}),
  };
}

function fineToApi(fine, { loan, book, member } = {}) {
  if (!fine) return null;
  return {
    id: fine.libraryId,
    loan_id: fine.loanId,
    member_id: fine.memberId,
    amount: fine.amount,
    reason: fine.reason,
    status: fine.status,
    issued_at: isoDate(fine.createdAt),
    paid_at: isoDate(fine.paidAt),
    ...(loan ? {
      due_date: isoDate(loan.dueDate),
      returned_at: isoDate(loan.returnedAt),
    } : {}),
    ...(book ? { book_title: book.title, isbn: book.isbn } : {}),
    ...(member ? {
      member_name: member.name,
      member_email: member.email,
      membership_number: member.membershipNumber,
    } : {}),
  };
}

function paginate(page, limit, totalItems) {
  return {
    page,
    limit,
    totalItems,
    totalPages: Math.ceil(totalItems / limit) || 1,
  };
}

module.exports = {
  bookToApi,
  copyToApi,
  fineToApi,
  isoDate,
  loanToApi,
  memberToApi,
  paginate,
  reservationToApi,
};
